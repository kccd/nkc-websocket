import {Socket} from 'socket.io';

export const SocketEventNames = {
  newMessageCountAndRedEnvelopeStatus: 'newMessageCountAndRedEnvelopeStatus',
  updateUserOnlineStatus: 'updateUserOnlineStatus',
  unreadMessageCount: 'unreadMessageCount',
  redEnvelopeStatus: 'redEnvelopeStatus',
  momentCommentMessage: 'momentCommentMessage',
};

export function SocketEmit(socket: Socket, eventName: string, params: unknown) {
  socket.emit(eventName, params);
}

export function SocketRoomEmit(
  room: {emit: (eventName: string, ...args: unknown[]) => boolean},
  eventName: string,
  params: unknown,
) {
  room.emit(eventName, params);
}
