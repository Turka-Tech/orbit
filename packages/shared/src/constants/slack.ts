export const SLACK_BOT_SCOPES = [
  'commands',
  'app_mentions:read',
  'channels:read',
  'channels:history',
  'groups:read',
  'groups:history',
  'chat:write',
  'links:read',
  'links:write',
  'im:write',
  'users:read',
  'users:read.email',
] as const;
