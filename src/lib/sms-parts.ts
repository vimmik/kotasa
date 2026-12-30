// Pure SMS maths, shared with tests and the /ops greeting form.

/** Sinhala/Tamil names or emoji need unicode mode. */
export const isUnicode = (message: string) => /[^\x00-\x7F]/.test(message);

/** How many SMS a message is billed as: 160 chars fit in one, longer ones go in 153-char parts (70/67 in unicode). */
export function smsParts(message: string) {
  const [single, part] = isUnicode(message) ? [70, 67] : [160, 153];
  return message.length <= single ? 1 : Math.ceil(message.length / part);
}
