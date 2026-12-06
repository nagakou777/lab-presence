const { ConflictError, NotFoundError } = require('../errors/AppError');

const parseRequestedAt = (value) => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed;
};

const normalizeQueueRecord = (record) => {
  if (!record || typeof record !== 'object') {
    return null;
  }

  const requestId = typeof record.request_id === 'string' ? record.request_id.trim() : '';
  const userId = Number(record.user_id);
  const userName = typeof record.user_name === 'string' ? record.user_name.trim() : '';
  const requestedAt = typeof record.requested_at === 'string' ? record.requested_at : '';

  if (!requestId || !Number.isFinite(userId)) {
    return null;
  }

  return {
    request_id: requestId,
    user_id: userId,
    user_name: userName,
    requested_at: requestedAt
  };
};

const pickLatestRecord = (records) => {
  let latestRecord = records[0];
  let latestTimestamp = parseRequestedAt(latestRecord.requested_at);

  for (let index = 1; index < records.length; index += 1) {
    const candidate = records[index];
    const candidateTimestamp = parseRequestedAt(candidate.requested_at);

    if (latestTimestamp && candidateTimestamp) {
      if (candidateTimestamp.getTime() > latestTimestamp.getTime()) {
        latestRecord = candidate;
        latestTimestamp = candidateTimestamp;
      }
      continue;
    }

    if (!latestTimestamp && candidateTimestamp) {
      latestRecord = candidate;
      latestTimestamp = candidateTimestamp;
      continue;
    }

    if (!latestTimestamp && !candidateTimestamp) {
      latestRecord = candidate;
    }
  }

  return latestRecord;
};

const createRemoteCheckoutSync = ({ gasQueueClient, statusService, logger = console }) => {
  const syncRemoteCheckouts = async () => {
    if (typeof gasQueueClient.isConfigured === 'function' && !gasQueueClient.isConfigured()) {
      return { fetchedCount: 0, updatedCount: 0, processedRequestIds: [] };
    }
    const queue = await gasQueueClient.fetchQueue();
    if (!Array.isArray(queue) || queue.length === 0) {
      return {
        fetchedCount: 0,
        updatedCount: 0,
        processedRequestIds: []
      };
    }

    const groupedByUser = new Map();
    const invalidRequestIds = [];

    queue.forEach((record) => {
      const normalized = normalizeQueueRecord(record);
      if (!normalized) {
        if (record && typeof record.request_id === 'string' && record.request_id.trim()) {
          invalidRequestIds.push(record.request_id.trim());
        }
        return;
      }

      const currentGroup = groupedByUser.get(normalized.user_id) || [];
      currentGroup.push(normalized);
      groupedByUser.set(normalized.user_id, currentGroup);
    });

    const processedRequestIds = [...invalidRequestIds];
    let updatedCount = 0;

    const orderedGroups = Array.from(groupedByUser.values()).sort((leftGroup, rightGroup) => {
      const leftLatest = parseRequestedAt(pickLatestRecord(leftGroup).requested_at);
      const rightLatest = parseRequestedAt(pickLatestRecord(rightGroup).requested_at);

      if (!leftLatest && !rightLatest) {
        return 0;
      }
      if (!leftLatest) {
        return 1;
      }
      if (!rightLatest) {
        return -1;
      }
      return leftLatest.getTime() - rightLatest.getTime();
    });

    for (const group of orderedGroups) {
      const latestRecord = pickLatestRecord(group);
      const requestIdsForUser = group.map((item) => item.request_id);

      try {
        await statusService.updateStatus({
          userId: latestRecord.user_id,
          newStatus: 'OUT',
          now: new Date(),
          actionBy: 'GAS'
        });
        updatedCount += 1;
        processedRequestIds.push(...requestIdsForUser);
      } catch (err) {
        if (err instanceof ConflictError || err instanceof NotFoundError) {
          logger.info?.(
            `Remote checkout skipped for user ${latestRecord.user_id}: ${err.message}`
          );
          processedRequestIds.push(...requestIdsForUser);
          continue;
        }

        logger.error?.(
          `Remote checkout sync failed for user ${latestRecord.user_id}:`,
          err
        );
      }
    }

    if (processedRequestIds.length > 0) {
      try {
        await gasQueueClient.markProcessed(processedRequestIds);
      } catch (err) {
        logger.error?.('Failed to acknowledge processed remote checkouts:', err);
      }
    }

    return {
      fetchedCount: queue.length,
      updatedCount,
      processedRequestIds
    };
  };

  const isConfigured = () => typeof gasQueueClient.isConfigured !== 'function' || gasQueueClient.isConfigured();

  return {
    isConfigured,
    syncRemoteCheckouts
  };
};

module.exports = {
  createRemoteCheckoutSync,
  normalizeQueueRecord,
  pickLatestRecord
};