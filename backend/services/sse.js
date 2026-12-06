const createSseHub = () => {
  const clients = new Set();

  const writeSseEvent = (res, event, data) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  const broadcastSseEvent = (event, data) => {
    for (const res of clients) {
      try {
        writeSseEvent(res, event, data);
      } catch (err) {
        console.error('Failed to write SSE event:', err);
        clients.delete(res);
      }
    }
  };

  const attachEventStream = (req, res) => {
    res.status(200);
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.flushHeaders();

    clients.add(res);
    writeSseEvent(res, 'connected', { ok: true, timestamp: new Date().toISOString() });

    const heartbeat = setInterval(() => {
      res.write(': keep-alive\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(res);
      res.end();
    });
  };

  const closeAllClients = () => {
    for (const res of clients) {
      try {
        res.end();
      } catch (err) {
        console.error('Error closing SSE connection:', err.message);
      }
    }
    clients.clear();
  };

  return {
    attachEventStream,
    broadcastSseEvent,
    closeAllClients
  };
};

module.exports = { createSseHub };
