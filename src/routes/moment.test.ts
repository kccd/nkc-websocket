import {beforeEach, describe, expect, jest, test} from '@jest/globals';
import type {Namespace, Socket} from 'socket.io';
import type {CheckUserMomentPermission as CheckUserMomentPermissionFn} from '../services/user';
import {GetMomentRoomName} from '../services/wsRoom';

const mockedCheckPermission = jest.fn<typeof CheckUserMomentPermissionFn>();

jest.doMock('../services/user', () => ({
  CheckUserMomentPermission: mockedCheckPermission,
}));

// 在 jest.doMock 注册完成后再加载待测模块（避免 tsc 无 hoist 导致真实依赖链被载入）
// eslint-disable-next-line @typescript-eslint/no-require-imports
const momentModule = require('./moment') as {
  default: (
    namespace: Namespace,
    socket: Socket,
    data?: {momentId?: unknown},
  ) => Promise<void>;
  LeaveMomentRoom: (
    socket: Socket,
    data?: {momentId?: unknown},
  ) => Promise<void>;
};
const JoinMomentRoom = momentModule.default;
const {LeaveMomentRoom} = momentModule;

function createMockSocket(uid?: string) {
  const joinMock = jest.fn<(room: string) => Promise<void>>(() =>
    Promise.resolve(),
  );
  const leaveMock = jest.fn<(room: string) => Promise<void>>(() =>
    Promise.resolve(),
  );
  const disconnectMock = jest.fn();
  const socket = {
    state: {uid},
    join: joinMock,
    leave: leaveMock,
    disconnect: disconnectMock,
  } as unknown as Socket;
  return {socket, joinMock, leaveMock, disconnectMock};
}

describe('moment socket room handlers', () => {
  beforeEach(() => {
    mockedCheckPermission.mockReset();
  });

  test('GetMomentRoomName 返回 MOMENT:${mid}', () => {
    expect(GetMomentRoomName('m123')).toBe('MOMENT:m123');
  });

  test('有权限时加入 MOMENT:${mid} 房间', async () => {
    mockedCheckPermission.mockResolvedValue({hasPermission: true});
    const {socket, joinMock, disconnectMock} = createMockSocket('u1');

    await JoinMomentRoom({} as Namespace, socket, {momentId: 'm123'});

    expect(mockedCheckPermission).toHaveBeenCalledWith('u1', 'm123');
    expect(joinMock).toHaveBeenCalledWith('MOMENT:m123');
    expect(disconnectMock).not.toHaveBeenCalled();
  });

  test('无权限时不加入房间且不断开全局连接', async () => {
    mockedCheckPermission.mockResolvedValue({hasPermission: false});
    const {socket, joinMock, disconnectMock} = createMockSocket('u1');

    await JoinMomentRoom({} as Namespace, socket, {momentId: 'm123'});

    expect(mockedCheckPermission).toHaveBeenCalledWith('u1', 'm123');
    expect(joinMock).not.toHaveBeenCalled();
    expect(disconnectMock).not.toHaveBeenCalled();
  });

  test('空 momentId 或缺失 uid 时直接忽略不触发 RPC', async () => {
    const noUid = createMockSocket('');
    await JoinMomentRoom({} as Namespace, noUid.socket, {momentId: 'm123'});

    const emptyId = createMockSocket('u1');
    await JoinMomentRoom({} as Namespace, emptyId.socket, {momentId: '   '});

    expect(mockedCheckPermission).not.toHaveBeenCalled();
    expect(noUid.joinMock).not.toHaveBeenCalled();
    expect(emptyId.joinMock).not.toHaveBeenCalled();
  });

  test('LeaveMomentRoom 仅在 momentId 合法时退出对应房间', async () => {
    const {socket, leaveMock} = createMockSocket('u1');

    await LeaveMomentRoom(socket, {momentId: ''});
    expect(leaveMock).not.toHaveBeenCalled();

    await LeaveMomentRoom(socket, {momentId: 'm123'});
    expect(leaveMock).toHaveBeenCalledWith('MOMENT:m123');
  });
});
