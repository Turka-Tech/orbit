function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
  const decoded = atob(base64);
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index += 1) {
    bytes[index] = decoded.charCodeAt(index);
  }
  return bytes;
}

function encodeBase64Url(value: Uint8Array): string {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
  'sign',
  'verify',
]);
const publicKey = await crypto.subtle.exportKey('jwk', pair.publicKey);
const privateKey = await crypto.subtle.exportKey('jwk', pair.privateKey);
if (publicKey.x === undefined || publicKey.y === undefined || privateKey.d === undefined) {
  throw new Error('The browser crypto provider did not export VAPID key material.');
}
const encodedPublicKey = encodeBase64Url(
  new Uint8Array([4, ...decodeBase64Url(publicKey.x), ...decodeBase64Url(publicKey.y)]),
);
process.stdout.write(
  [
    'PUSH_VAPID_SUBJECT=mailto:notifications@orbit.local',
    `PUSH_VAPID_PUBLIC_KEY=${encodedPublicKey}`,
    `PUSH_VAPID_PRIVATE_KEY=${privateKey.d}`,
    '',
  ].join('\n'),
);
