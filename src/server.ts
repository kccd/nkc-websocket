import {env} from '@/modules/env';
import {logger} from '@/modules/logger';
import {StartWebsocketServer, StopWebsocketServer} from './websocket';

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info('Received %s, shutting down websocket server...', signal);

  const forceTimer = setTimeout(() => {
    process.exit(0);
  }, 5_000);
  forceTimer.unref();

  try {
    await StopWebsocketServer();
  } catch (err) {
    logger.error(err);
  } finally {
    clearTimeout(forceTimer);
    process.exit(0);
  }
}

async function run() {
  logger.info('Service starting, Env: %s', env);
  await StartWebsocketServer();
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

run().catch(err => {
  logger.error(err);
  process.exit(1);
});
