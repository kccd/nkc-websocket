import {ISocket} from '@/interfaces/ws';
import {logger} from '@/modules/logger';
import {websocketRpcService} from '@/services/websocketRpc';
import {Socket} from 'socket.io';

export async function SocketioAuth(socket: Socket, next: () => void) {
  try {
    const {handshake, state} = socket as unknown as ISocket;
    const {secret} = handshake.query;
    const cookie =
      handshake.headers.cookie ||
      (typeof secret === 'string' ? secret : undefined);
    const {os} = state;
    // 通过 BullMQ RPC 队列从 nkc 服务获取认证信息
    const authInfo = await websocketRpcService.auth(cookie, os);
    const {uid, onlineStatus, friendsUid, newMessageCount, redEnvelopeStatus} =
      authInfo;
    state.uid = uid;
    state.onlineStatus = onlineStatus;
    state.friendsUid = friendsUid;
    state.newMessageCount = newMessageCount;
    state.redEnvelopeStatus = redEnvelopeStatus;
    await (next as () => Promise<void>)();
  } catch (err) {
    logger.error((err as Error).message);
    await (next as unknown as (v: unknown) => Promise<void>)(err);
  }
}
