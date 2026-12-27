import { useState } from 'react';
import { put } from '../api';
import { Loading, useLoad } from '../store';
import { Badge, Do, F, Text } from '../ui';

export function AssistantTab() {
  const l = useLoad<{ claude: boolean }>('assistant/setup'), [key, setKey] = useState('');
  return <section className="panel stack"><h2>Voice assistant</h2>
    <p>Press the microphone at the top of any page and speak, for example "check order 12", "how much does Sample Shop owe" or "received 5000 cash from Sample Shop". It does only what your own sign-in allows, and asks for a yes before it changes anything.</p>
    <p>With "Keep listening" on, begin each sentence with "TexPro". That works while this page is open on the screen.</p>
    <p className="muted small">Chrome turns speech into text at Google, so the sound of your voice goes there while it listens. Shop records are never sent. Only the sentence you said goes to the AI, and only when the system does not know it already.</p>
    <Loading of={l}>{() => l.data!.claude
      ? <div className="row"><Badge c="green">Claude is connected</Badge><Do className="btn" act={async () => { l.set(await put('assistant/setup', { key: '' })); }}>Remove the key</Do></div>
      : <><h3>Better understanding with Claude (you can skip this)</h3>
        <p>It works now with free AI. With a Claude key it understands unusual sentences better. Claude charges for use, paid from credit you buy: a few hundred spoken sentences cost well under one US dollar.</p>
        <ol><li>Sign in at <a href="https://platform.claude.com" target="_blank" rel="noreferrer">platform.claude.com</a> and add credit under Billing.</li><li>Open API keys, press Create key and copy it.</li><li>Paste it here and save. It is kept on the server and never shown again.</li></ol>
        <F label="Claude key"><Text v={key} set={setKey} type="password" autoComplete="off" placeholder="sk-ant-" /></F>
        <div><Do className="btn main-btn" disabled={!key.trim()} act={async () => { l.set(await put('assistant/setup', { key: key.trim() })); setKey(''); }}>Save and check the key</Do></div></>}</Loading>
  </section>;
}
