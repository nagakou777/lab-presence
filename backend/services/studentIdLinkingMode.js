const LINKING_MODE_TIMEOUT_MS = 60 * 1000;

const createStudentIdLinkingMode = ({
  timeoutMs = LINKING_MODE_TIMEOUT_MS,
  onExpired = null
} = {}) => {
  let pending = null;

  const clearPending = () => {
    if (pending && pending.timer) {
      clearTimeout(pending.timer);
    }
    pending = null;
  };

  const getState = (now = new Date()) => {
    if (!pending) {
      return null;
    }
    if (pending.expiresAt <= now) {
      const expiredState = { ...pending };
      clearPending();
      if (typeof onExpired === 'function') {
        onExpired({ ...expiredState, expiredAt: now });
      }
      return null;
    }
    return {
      userId: pending.userId,
      startedAt: new Date(pending.startedAt),
      expiresAt: new Date(pending.expiresAt)
    };
  };

  const start = ({ userId, now = new Date() }) => {
    clearPending();

    const expiresAt = new Date(now.getTime() + timeoutMs);
    const timer = setTimeout(() => {
      const current = pending;
      if (!current) {
        return;
      }
      clearPending();
      if (typeof onExpired === 'function') {
        onExpired({ ...current, expiredAt: new Date() });
      }
    }, timeoutMs);

    pending = {
      userId,
      startedAt: new Date(now),
      expiresAt,
      timer
    };

    return {
      user_id: userId,
      started_at: pending.startedAt.toISOString(),
      expires_at: expiresAt.toISOString(),
      timeout_seconds: Math.floor(timeoutMs / 1000)
    };
  };

  const cancel = () => {
    if (!pending) {
      return false;
    }
    clearPending();
    return true;
  };

  const consumeIfPending = (now = new Date()) => {
    const state = getState(now);
    if (!state) {
      return null;
    }
    clearPending();
    return state;
  };

  return {
    start,
    cancel,
    getState,
    consumeIfPending,
    timeoutMs
  };
};

module.exports = {
  createStudentIdLinkingMode,
  LINKING_MODE_TIMEOUT_MS
};
