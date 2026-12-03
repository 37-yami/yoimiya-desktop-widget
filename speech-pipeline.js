/** Serial synthesis starts with the first streamed sentence, independently of LLM completion. */
function createSpeechPipeline({ requestId, canSend, canSpeak, health, synthesize, send }) {
  let chain = Promise.resolve();
  let synthesisFailed = false;
  return {
    push(text) {
      chain = chain.then(async () => {
        if (!canSend() || !canSpeak()) return;
        let audio = null;
        if (!synthesisFailed && (await health)) {
          if (!canSend() || !canSpeak()) return;
          try {
            audio = await synthesize(text);
          } catch (_) {
            synthesisFailed = true;
          }
        }
        if (canSend() && canSpeak()) send({ requestId, text, audio });
      });
    },
    drain: () => chain,
  };
}

module.exports = { createSpeechPipeline };
