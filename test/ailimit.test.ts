import { expect, test, vi } from 'vitest';
import { hear, understand } from '../src/assistant';

test('when the free AI is used up the assistant says what still works, and asks only once', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const run = vi.fn(async () => { throw new Error('3036: you have used up your daily free allocation of 10,000 neurons'); });
  const c = (body: object): any => ({ env: { AI: { run } }, body });
  await expect(understand(c({ text: 'has the shop settled everything' }))).rejects.toThrow(/free AI is used up.*check order 12.*5:30/);
  expect(run).toHaveBeenCalledTimes(1);
  await expect(understand(c({ text: 'open bills' }))).resolves.toMatchObject({ action: 'open_page', page: 'bills' });
  await expect(hear(c({ audio: 'AAAA' }))).rejects.toThrow(/Type it instead/);
  run.mockImplementation(async () => { throw new Error('some other trouble'); });
  await expect(understand(c({ text: 'has the shop settled everything' }))).rejects.toThrow(/could not work that out/);
});
