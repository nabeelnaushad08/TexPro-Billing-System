export function AssistantTab() {
  return <section className="panel stack"><h2>Voice assistant</h2>
    <p>Press the microphone at the top of any page and speak, for example "check order 12", "how much does Sample Shop owe" or "received 5000 cash from Sample Shop". It does only what your own sign-in allows, and asks for a yes before it changes anything.</p>
    <p>With "Keep listening" on, begin each sentence with "TexPro". That works while this page is open on the screen.</p>
    <p>It is free. Everyday sentences are understood by the system itself. Unusual ones use Cloudflare's free AI, which has a daily amount. If that runs out, simple sentences still work, and the rest work again after 5:30 in the morning.</p>
    <p className="muted small">Chrome turns speech into text at Google, so the sound of your voice goes there while it listens. Shop records are never sent. Only the sentence you said goes to the AI, and only when the system does not know it already.</p>
  </section>;
}
