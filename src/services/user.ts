import {websocketRpcService} from '@/services/websocketRpc';

export function GetUserFriendsUid(uid: string): Promise<string[]> {
  return websocketRpcService.getUserFriendsUid(uid);
}

export function CheckUserForumPermission(
  uid: string,
  fid: string,
): Promise<{hasPermission: boolean}> {
  return websocketRpcService.checkUserForumPermission(uid, fid);
}

export function CheckUserPostPermission(
  uid: string,
  pid: string,
): Promise<{hasPermission: boolean}> {
  return websocketRpcService.checkUserPostPermission(uid, pid);
}

export function CheckUserMomentPermission(
  uid: string,
  momentId: string,
): Promise<{hasPermission: boolean}> {
  return websocketRpcService.checkUserMomentPermission(uid, momentId);
}
