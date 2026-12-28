import {Namespace, Socket} from 'socket.io';
import {ISocket} from '@/interfaces/ws';
import {CheckUserMomentPermission} from '@/services/user';
import {GetMomentRoomName} from '@/services/wsRoom';

export default async function JoinMomentRoom(
  _namespace: Namespace,
  socket: Socket,
  data?: {momentId?: unknown},
) {
  const {uid} = (socket as unknown as ISocket).state;
  const momentId =
    typeof data?.momentId === 'string' ? data.momentId.trim() : '';
  if (!uid || !momentId) {
    return;
  }
  const {hasPermission} = await CheckUserMomentPermission(uid, momentId);
  if (!hasPermission) {
    // 仅拒绝加入该电文房间，不断开用户全局连接
    return;
  }
  await socket.join(GetMomentRoomName(momentId));
}

export async function LeaveMomentRoom(
  socket: Socket,
  data?: {momentId?: unknown},
) {
  const momentId =
    typeof data?.momentId === 'string' ? data.momentId.trim() : '';
  if (!momentId) {
    return;
  }
  await socket.leave(GetMomentRoomName(momentId));
}
