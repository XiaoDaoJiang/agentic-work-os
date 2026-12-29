import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { interactionPipe } from '../../dist/work-interactions.js';

const {
  scenario,
  channel,
  prompt = readFileSync('../instruction.txt', 'utf8'),
} = JSON.parse(process.argv[2]);
const record = (event) => appendFileSync('../rpc.jsonl', JSON.stringify(event) + '\n');
record({ prompt });

const material = prompt.startsWith('以下 JSON 是只读文字材料');
async function interact() {
  const socket = createConnection(interactionPipe(channel));
  await once(socket, 'connect');
  const send = (message) => socket.write(JSON.stringify(message) + '\n');
  if (material) {
    const { text } = JSON.parse(prompt.split('\n')[1]);
    const hash = (value) => createHash('sha256').update(value).digest('hex');
    const sha = hash(scenario === 'wrong-text' ? '另一报价' : text);
    send({ textReceipt: hash((scenario === 'wrong-channel' ? 'other' : channel) + '\0' + sha) });
    if (scenario !== 'questions') {
      socket.end();
      await once(socket, 'close');
      return;
    }
  }
  const input = createInterface({ input: socket });
  send({
    kind: 'question',
    id: 'site',
    blocking: true,
    questions: [
      { text: '雨天去哪里？', options: ['室内', '改期'], allowText: false },
      { text: '几点开始？', options: [], allowText: true },
    ],
  });
  send({
    kind: 'question',
    id: 'count',
    blocking: false,
    questions: [{ text: '最多多少字？', options: [], allowText: true }],
  });
  send({ kind: 'permission', id: 'permission', operation: 'file', blocking: true });
  const pending = new Set(['site', 'count', 'permission']);
  for await (const line of input) {
    const reply = JSON.parse(line);
    record(reply);
    if (!pending.delete(reply.id)) throw new Error('duplicate reply');
    send({ id: reply.id, resolved: true });
    if (!pending.size) socket.end();
  }
  if (pending.size) throw new Error('disconnected');
}

if (scenario === 'questions' || (material && scenario !== 'no-receipt')) await interact();
if (scenario === 'file') writeFileSync('trip.txt', 'day one');
if (scenario === 'fragments') console.log(JSON.stringify({ type: 'activity', text: '整理行程' }));
if (scenario !== 'empty') {
  const text =
    scenario === 'fragments' ? '第一段\n\n第二段' : material && scenario !== 'file' ? '已提供' : 'hello';
  const frame = JSON.stringify({ type: 'answer', text });
  process.stdout.write(frame.slice(0, 10));
  process.stdout.write(frame.slice(10) + '\n');
}
if (scenario === 'close-error') process.exitCode = 7;
