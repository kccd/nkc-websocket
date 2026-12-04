import {logger} from '@/modules/logger';
import {createBullWorker} from '@/modules/queue';
import {CommonSpace} from '@/modules/socket';
import {WSSToRoom, WSSToRooms} from '@/modules/wss';
import {Job, Worker} from 'bullmq';

export type WebsocketPushJobData =
  | {
      type: 'room';
      room: string;
      event: string;
      data?: unknown;
    }
  | {
      type: 'rooms';
      rooms: string[];
      event: string;
      data?: unknown;
    };

const PUSH_QUEUE_NAME = 'websocket-push';

class WebsocketPushService {
  private worker: Worker<WebsocketPushJobData, void> | null = null;

  private handlePushJob = (
    job: Job<WebsocketPushJobData, void>,
  ): Promise<void> => {
    if (CommonSpace == null) {
      logger.error('[WebsocketPush] Socket.IO server is not initialized');
      return Promise.resolve();
    }

    const payload = job.data;
    if (payload.type === 'room') {
      const {room, event, data} = payload;
      CommonSpace.to(room).emit(event, data);
      WSSToRoom(room, event, data);
      logger.debug(
        '[WebsocketPush] Sent message to room %s: event=%s',
        room,
        event,
      );
      return Promise.resolve();
    }

    if (payload.type === 'rooms') {
      const {rooms, event, data} = payload;
      if (rooms.length === 0) {
        return Promise.resolve();
      }
      let target = CommonSpace.to(rooms[0]);
      for (let i = 1; i < rooms.length; i++) {
        target = target.to(rooms[i]);
      }
      target.emit(event, data);
      WSSToRooms(rooms, event, data);
      logger.debug(
        '[WebsocketPush] Sent message to rooms %s: event=%s',
        rooms.join(', '),
        event,
      );
    }

    return Promise.resolve();
  };

  async start(): Promise<void> {
    if (this.worker) {
      return;
    }
    const worker = createBullWorker<WebsocketPushJobData, void>(
      PUSH_QUEUE_NAME,
      this.handlePushJob,
      {concurrency: 20},
    );
    worker.on('error', err => {
      logger.error('[WebsocketPush] BullMQ worker error: %s', err.message);
    });
    this.worker = worker;
    await worker.waitUntilReady();
    logger.info('[WebsocketPush] Push worker is ready');
  }

  async stop(): Promise<void> {
    if (!this.worker) {
      return;
    }
    const worker = this.worker;
    this.worker = null;
    await worker.close();
  }
}

export const websocketPushService = new WebsocketPushService();
