import {logger} from '@/modules/logger';
import {SocketioInit, SocketioInstance} from '@/modules/socket';
import {onlineStatusSyncService} from '@/services/onlineStatusSync';
import {websocketPushService} from '@/services/websocketPush';
import {websocketRpcService} from '@/services/websocketRpc';
import {createAdapter} from '@socket.io/redis-adapter';
import {createServer, Server} from 'http';
import {hostname} from 'os';
import {createClient} from 'redis';
import {GetRedisConfigs, GetServerConfigs} from './modules/configs';
import {WSSClose, WSSInit} from './modules/wss';

let activeHttpServer: Server | null = null;
let activePubClient: ReturnType<typeof createClient> | null = null;
let activeSubClient: ReturnType<typeof createClient> | null = null;

export async function StartWebsocketServer() {
  const {host, port} = GetServerConfigs();
  const {url} = GetRedisConfigs();
  const httpServer = createServer();
  activeHttpServer = httpServer;

  const pubClient = createClient({url});
  const subClient = pubClient.duplicate();
  activePubClient = pubClient;
  activeSubClient = subClient;

  const socket = SocketioInit(httpServer);

  WSSInit(httpServer);

  await Promise.all([pubClient.connect(), subClient.connect()]);
  (socket.adapter as (v: unknown) => undefined)(
    createAdapter(pubClient, subClient),
  );

  await websocketRpcService.start();
  await onlineStatusSyncService.start(`${hostname()}_${process.pid}`);
  await websocketPushService.start();

  await new Promise<void>(resolve => {
    httpServer.listen(port, host, () => {
      logger.info(
        `[HttpServer] Websocket server is running at ${host}:${port}`,
      );
      resolve();
    });
  });
}

export async function StopWebsocketServer() {
  await websocketPushService.stop().catch(err => logger.error(err));
  await WSSClose().catch(err => logger.error(err));

  const server = activeHttpServer;
  activeHttpServer = null;
  if (SocketioInstance) {
    const io = SocketioInstance;
    await new Promise<void>(resolve => {
      void io.close(() => resolve());
      server?.closeAllConnections?.();
    });
  } else if (server) {
    await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  await Promise.allSettled([
    onlineStatusSyncService.stop(),
    websocketRpcService.stop(),
  ]);
  if (activePubClient) {
    const client = activePubClient;
    activePubClient = null;
    await client.quit().catch(err => logger.error(err));
  }
  if (activeSubClient) {
    const client = activeSubClient;
    activeSubClient = null;
    await client.quit().catch(err => logger.error(err));
  }
}
