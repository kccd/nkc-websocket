import {logger} from '@/modules/logger';
import {createBullQueue} from '@/modules/queue';
import {Queue} from 'bullmq';

export type OnlineStatus = '' | 'web' | 'app';
export type ActiveOnlineStatus = 'web' | 'app';

export interface OnlineStatusUpdateItem {
  uid: string;
  online: OnlineStatus;
}

export interface OnlineStatusSnapshotItem {
  uid: string;
  online: ActiveOnlineStatus;
}

type SyncUserOnlineStatusJobData =
  | {
      type: 'reset';
      instanceId?: string;
      timestamp?: number;
    }
  | {
      type: 'batch';
      updates: OnlineStatusUpdateItem[];
      timestamp?: number;
    }
  | {
      type: 'snapshot';
      users: OnlineStatusSnapshotItem[];
      timestamp?: number;
    };

export interface ConnectionStatusChange {
  uid: string;
  prevStatus: OnlineStatus;
  nextStatus: OnlineStatus;
  changed: boolean;
}

const QUEUE_BASE_NAME = 'sync-user-online-status';
const FLUSH_INTERVAL_MS = 10_000;
const MAX_BATCH_SIZE = 200;
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const JOB_RETENTION_OPTIONS = {
  removeOnComplete: {count: 200},
  removeOnFail: {count: 500},
};

export function formatOnlineStatusText(status: OnlineStatus): string {
  if (status === 'web') {
    return '网页在线';
  }
  if (status === 'app') {
    return '手机在线';
  }
  return '离线';
}

/**
 * 基于单实例部署前提的在线状态同步服务：
 * - 启动 reset 与定期 snapshot 均以当前单实例内存连接表作为全站唯一在线状态真值源
 */
class OnlineStatusSyncService {
  private queue: Queue<SyncUserOnlineStatusJobData> | null = null;
  private connections = new Map<
    string,
    {uid: string; os: ActiveOnlineStatus}
  >();
  private userConnections = new Map<string, Map<string, ActiveOnlineStatus>>();
  private lastSyncedStatus = new Map<string, OnlineStatus>();
  private inflightBatch = new Map<string, OnlineStatus>();
  private dirtyUpdates = new Map<string, OnlineStatus>();
  private flushTimer: NodeJS.Timeout | null = null;
  private snapshotTimer: NodeJS.Timeout | null = null;
  private isFlushing = false;
  private isSnapshotting = false;
  private activeFlushPromise: Promise<void> | null = null;
  private activeSnapshotPromise: Promise<void> | null = null;

  /** 获取当前用户在内存连接表中的有效在线状态（取最近一次活跃连接的端类型） */
  getEffectiveStatus(uid: string): OnlineStatus {
    const connMap = this.userConnections.get(uid);
    if (!connMap || connMap.size === 0) {
      return '';
    }
    let latestStatus: ActiveOnlineStatus = 'web';
    for (const status of connMap.values()) {
      latestStatus = status;
    }
    return latestStatus;
  }

  private recordStatusChange(
    uid: string,
    prevStatus: OnlineStatus,
    nextStatus: OnlineStatus,
  ): void {
    if (prevStatus === nextStatus) {
      return;
    }
    const synced =
      this.inflightBatch.get(uid) ?? this.lastSyncedStatus.get(uid) ?? '';
    if (nextStatus === synced) {
      // 同一冲刷窗口内断线并重连回已同步状态时直接抵消，不产生队列通信
      this.dirtyUpdates.delete(uid);
      return;
    }
    this.dirtyUpdates.set(uid, nextStatus);
    if (this.dirtyUpdates.size >= MAX_BATCH_SIZE) {
      void this.flushDirtyUpdates();
    }
  }

  /** 登记一条已通过认证的连接 */
  registerConnection(
    connectionKey: string,
    uid: string,
    os: ActiveOnlineStatus,
  ): ConnectionStatusChange {
    if (this.connections.has(connectionKey)) {
      this.unregisterConnection(connectionKey);
    }
    const prevStatus = this.getEffectiveStatus(uid);
    this.connections.set(connectionKey, {uid, os});

    let connMap = this.userConnections.get(uid);
    if (!connMap) {
      connMap = new Map<string, ActiveOnlineStatus>();
      this.userConnections.set(uid, connMap);
    }
    connMap.set(connectionKey, os);

    const nextStatus = this.getEffectiveStatus(uid);
    this.recordStatusChange(uid, prevStatus, nextStatus);
    return {
      uid,
      prevStatus,
      nextStatus,
      changed: prevStatus !== nextStatus,
    };
  }

  /** 注销一条已断开的连接 */
  unregisterConnection(connectionKey: string): ConnectionStatusChange | null {
    const record = this.connections.get(connectionKey);
    if (!record) {
      return null;
    }
    this.connections.delete(connectionKey);

    const {uid} = record;
    const prevStatus = this.getEffectiveStatus(uid);
    const connMap = this.userConnections.get(uid);
    if (connMap) {
      connMap.delete(connectionKey);
      if (connMap.size === 0) {
        this.userConnections.delete(uid);
      }
    }

    const nextStatus = this.getEffectiveStatus(uid);
    this.recordStatusChange(uid, prevStatus, nextStatus);
    return {
      uid,
      prevStatus,
      nextStatus,
      changed: prevStatus !== nextStatus,
    };
  }

  /** 启动同步服务：先投递 reset 清零旧在线状态，再开启节流批量与定期快照 */
  async start(instanceId: string): Promise<void> {
    if (this.queue) {
      return;
    }
    const queue = createBullQueue<SyncUserOnlineStatusJobData>(
      QUEUE_BASE_NAME,
      JOB_RETENTION_OPTIONS,
    );
    queue.on('error', err => {
      logger.error('[OnlineStatusSync] BullMQ queue error: %s', err.message);
    });
    this.queue = queue;

    await queue.add('reset', {
      type: 'reset',
      instanceId,
      timestamp: Date.now(),
    });
    this.lastSyncedStatus.clear();
    logger.info(
      '[OnlineStatusSync] 已投递全量重置在线状态任务 instanceId=%s',
      instanceId,
    );

    this.flushTimer = setInterval(() => {
      void this.flushDirtyUpdates();
    }, FLUSH_INTERVAL_MS);
    this.flushTimer.unref();

    this.snapshotTimer = setInterval(() => {
      void this.pushOnlineSnapshot();
    }, SNAPSHOT_INTERVAL_MS);
    this.snapshotTimer.unref();
  }

  /** 冲刷待同步的增量在线状态变更 */
  async flushDirtyUpdates(): Promise<void> {
    const queue = this.queue;
    if (!queue || this.isFlushing || this.dirtyUpdates.size === 0) {
      return;
    }
    this.isFlushing = true;
    const entries = [...this.dirtyUpdates.entries()];
    this.dirtyUpdates.clear();
    this.inflightBatch.clear();
    for (const [uid, online] of entries) {
      this.inflightBatch.set(uid, online);
    }

    const run = (async () => {
      try {
        const updates: OnlineStatusUpdateItem[] = entries.map(
          ([uid, online]) => ({
            uid,
            online,
          }),
        );
        await queue.add('batch', {
          type: 'batch',
          updates,
          timestamp: Date.now(),
        });
        for (const [uid, online] of entries) {
          if (online === '') {
            this.lastSyncedStatus.delete(uid);
          } else {
            this.lastSyncedStatus.set(uid, online);
          }
        }
      } catch (err) {
        logger.error(
          '[OnlineStatusSync] 批量同步在线状态失败: %s',
          (err as Error).message,
        );
        for (const [uid, online] of entries) {
          if (!this.dirtyUpdates.has(uid)) {
            this.dirtyUpdates.set(uid, online);
          }
        }
      } finally {
        this.inflightBatch.clear();
        this.isFlushing = false;
        this.activeFlushPromise = null;
      }
    })();

    this.activeFlushPromise = run;
    await run;
  }

  /** 定时投递全量在线快照，兜底修复漂移 */
  async pushOnlineSnapshot(): Promise<void> {
    const queue = this.queue;
    if (!queue || this.isSnapshotting) {
      return;
    }
    this.isSnapshotting = true;
    const run = (async () => {
      try {
        const snapshotMap = new Map<string, ActiveOnlineStatus>();
        const users: OnlineStatusSnapshotItem[] = [];
        for (const uid of this.userConnections.keys()) {
          const status = this.getEffectiveStatus(uid);
          if (status === 'web' || status === 'app') {
            snapshotMap.set(uid, status);
            users.push({uid, online: status});
          }
        }

        await queue.add('snapshot', {
          type: 'snapshot',
          users,
          timestamp: Date.now(),
        });

        this.lastSyncedStatus.clear();
        for (const [uid, status] of snapshotMap.entries()) {
          this.lastSyncedStatus.set(uid, status);
        }
        for (const [uid, dirtyStatus] of this.dirtyUpdates.entries()) {
          if ((snapshotMap.get(uid) ?? '') === dirtyStatus) {
            this.dirtyUpdates.delete(uid);
          }
        }
      } catch (err) {
        logger.error(
          '[OnlineStatusSync] 投递全量在线状态快照失败: %s',
          (err as Error).message,
        );
      } finally {
        this.isSnapshotting = false;
        this.activeSnapshotPromise = null;
      }
    })();

    this.activeSnapshotPromise = run;
    await run;
  }

  /** 停止同步服务并尽量冲刷残余变更 */
  async stop(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.snapshotTimer) {
      clearInterval(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    if (this.activeSnapshotPromise) {
      await this.activeSnapshotPromise;
    }
    if (this.activeFlushPromise) {
      await this.activeFlushPromise;
    }
    await this.flushDirtyUpdates();
    if (this.queue) {
      const queue = this.queue;
      this.queue = null;
      await queue.close();
    }
  }
}

export const onlineStatusSyncService = new OnlineStatusSyncService();
