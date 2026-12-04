import {ISocket} from '@/interfaces/ws';
import {SocketEmit, SocketEventNames, SocketRoomEmit} from '@/modules/comm';
import {logger} from '@/modules/logger';
import {
  formatOnlineStatusText,
  onlineStatusSyncService,
} from '@/services/onlineStatusSync';
import {GetUserFriendsUid} from '@/services/user';
import {GetUserRoomName} from '@/services/wsRoom';
import {Namespace, Socket} from 'socket.io';
import {GetRoomClientsId} from '../services/wsClient';

export default async function (namespace: Namespace, socket: Socket) {
  const {
    uid = '',
    os = 'web',
    onlineStatus = '',
    friendsUid = [],
    newMessageCount,
    redEnvelopeStatus,
  } = (socket as unknown as ISocket).state;
  const userRoom = GetUserRoomName(uid);
  await socket.join(userRoom);
  if (!socket.connected) {
    return;
  }
  onlineStatusSyncService.registerConnection(
    `sio:${socket.id}`,
    uid,
    os === 'app' ? 'app' : 'web',
  );

  setTimeout(() => {
    try {
      SocketEmit(socket, SocketEventNames.unreadMessageCount, {
        newMessageCount,
      });
      SocketEmit(socket, SocketEventNames.redEnvelopeStatus, {
        redEnvelopeStatus,
      });
    } catch (error) {
      logger.error(error);
    }
  }, 1000);

  // 发送上线通知
  for (const friendUid of friendsUid) {
    const roomName = GetUserRoomName(friendUid);
    SocketRoomEmit(
      namespace.in(roomName),
      SocketEventNames.updateUserOnlineStatus,
      {
        uid,
        status: onlineStatus,
      },
    );
  }
  // 发送离线通知
  socket.on('disconnect', async () => {
    const change = onlineStatusSyncService.unregisterConnection(
      `sio:${socket.id}`,
    );
    try {
      const clients = await GetRoomClientsId(namespace, userRoom);
      if (clients.length === 0 && (change?.nextStatus ?? '') === '') {
        const offlineStatusText = formatOnlineStatusText('');
        const currentFriendsUid = await GetUserFriendsUid(uid);
        for (const friendUid of currentFriendsUid) {
          const roomName = GetUserRoomName(friendUid);
          SocketRoomEmit(
            namespace.in(roomName),
            SocketEventNames.updateUserOnlineStatus,
            {
              uid,
              status: offlineStatusText,
            },
          );
        }
      }
    } catch (err) {
      logger.error(err);
    }
  });
}
