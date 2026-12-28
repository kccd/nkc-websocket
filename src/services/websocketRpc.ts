import {AuthInfo} from '@/interfaces/ws';
import {logger} from '@/modules/logger';
import {createBullQueue, createBullQueueEvents} from '@/modules/queue';
import {Queue, QueueEvents} from 'bullmq';

type WebsocketRpcJobData =
  | {
      action: 'auth';
      cookie?: string;
      os: string;
    }
  | {
      action: 'getUserFriendsUid';
      uid: string;
    }
  | {
      action: 'checkUserForumPermission';
      uid: string;
      fid: string;
    }
  | {
      action: 'checkUserPostPermission';
      uid: string;
      pid: string;
    }
  | {
      action: 'checkUserMomentPermission';
      uid: string;
      momentId: string;
    };

type WebsocketRpcResult = AuthInfo | string[] | {hasPermission: boolean};

const RPC_QUEUE_NAME = 'websocket-rpc';
const RPC_TIMEOUT_MS = 15_000;
const RPC_JOB_OPTIONS = {
  attempts: 1,
  removeOnComplete: {count: 100},
  removeOnFail: {count: 500},
};

class WebsocketRpcService {
  private queue: Queue<WebsocketRpcJobData, WebsocketRpcResult> | null = null;
  private queueEvents: QueueEvents | null = null;

  async start(): Promise<void> {
    if (this.queue && this.queueEvents) {
      return;
    }
    const queue = createBullQueue<WebsocketRpcJobData, WebsocketRpcResult>(
      RPC_QUEUE_NAME,
      RPC_JOB_OPTIONS,
    );
    const queueEvents = createBullQueueEvents(RPC_QUEUE_NAME);
    queue.on('error', err => {
      logger.error('[WebsocketRpc] BullMQ queue error: %s', err.message);
    });
    queueEvents.on('error', err => {
      logger.error('[WebsocketRpc] BullMQ queueEvents error: %s', err.message);
    });
    this.queue = queue;
    this.queueEvents = queueEvents;
    await queueEvents.waitUntilReady();
    logger.info('[WebsocketRpc] RPC client is ready');
  }

  private async call<T extends WebsocketRpcResult>(
    jobName: WebsocketRpcJobData['action'],
    payload: WebsocketRpcJobData,
  ): Promise<T> {
    if (!this.queue || !this.queueEvents) {
      throw new Error('WebsocketRpcService is not initialized');
    }
    const job = await this.queue.add(jobName, payload);
    return (await job.waitUntilFinished(this.queueEvents, RPC_TIMEOUT_MS)) as T;
  }

  auth(cookie: string | undefined, os: string): Promise<AuthInfo> {
    return this.call<AuthInfo>('auth', {action: 'auth', cookie, os});
  }

  getUserFriendsUid(uid: string): Promise<string[]> {
    return this.call<string[]>('getUserFriendsUid', {
      action: 'getUserFriendsUid',
      uid,
    });
  }

  checkUserForumPermission(
    uid: string,
    fid: string,
  ): Promise<{hasPermission: boolean}> {
    return this.call<{hasPermission: boolean}>('checkUserForumPermission', {
      action: 'checkUserForumPermission',
      uid,
      fid,
    });
  }

  checkUserPostPermission(
    uid: string,
    pid: string,
  ): Promise<{hasPermission: boolean}> {
    return this.call<{hasPermission: boolean}>('checkUserPostPermission', {
      action: 'checkUserPostPermission',
      uid,
      pid,
    });
  }

  checkUserMomentPermission(
    uid: string,
    momentId: string,
  ): Promise<{hasPermission: boolean}> {
    return this.call<{hasPermission: boolean}>('checkUserMomentPermission', {
      action: 'checkUserMomentPermission',
      uid,
      momentId,
    });
  }

  async stop(): Promise<void> {
    if (this.queueEvents) {
      const queueEvents = this.queueEvents;
      this.queueEvents = null;
      await queueEvents.close();
    }
    if (this.queue) {
      const queue = this.queue;
      this.queue = null;
      await queue.close();
    }
  }
}

export const websocketRpcService = new WebsocketRpcService();
