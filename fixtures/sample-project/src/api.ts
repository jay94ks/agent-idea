export interface UserItem {
  id: string;
  name: string;
  active: boolean;
}

export function listUsers(users: UserItem[]): UserItem[] {
  return users;
}
