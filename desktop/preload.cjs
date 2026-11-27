const { contextBridge } = require('electron');

const apiPort = process.env.STOCK_LAB_API_PORT ?? '8787';
const argumentValue = (name) => process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3) ?? '';
const recordingSessionId = process.env.JABUTI_RECORDING_SESSION_ID || argumentValue('jabuti-recording-session-id');
const recordingCallbackUrl = process.env.JABUTI_RECORDING_CALLBACK_URL || argumentValue('jabuti-recording-callback-url');
const replayFile = process.env.JABUTI_REPLAY_FILE || argumentValue('jabuti-replay-file');
const replaySessionId = process.env.JABUTI_REPLAY_SESSION_ID || argumentValue('jabuti-replay-session-id');
const replayCallbackUrl = process.env.JABUTI_REPLAY_CALLBACK_URL || argumentValue('jabuti-replay-callback-url');
const replayStepsArgument = argumentValue('jabuti-replay-steps');
let replaySteps = [];
if (replayStepsArgument) {
  try {
    const payload = JSON.parse(decodeURIComponent(replayStepsArgument));
    replaySteps = Array.isArray(payload) ? payload : [];
  } catch (error) {
    console.error('[stock-lab] replay-steps-read-failed', error.message);
  }
}

contextBridge.exposeInMainWorld('stockLabDesktop', {
  platform: process.platform,
  version: process.versions.electron,
  apiUrl: `http://localhost:${apiPort}/api`,
  recordingSessionId,
  recordingCallbackUrl,
  replaySteps,
  replaySessionId,
  replayCallbackUrl,
});
