// Room and account names: they become file names, on NTFS too.
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9_-])?$/;
export const validName = (name: string): boolean => NAME.test(name) && !name.includes('..');
