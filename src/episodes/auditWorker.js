import { audit } from './audit'
onmessage = ({ data }) =>
  audit(data, (progress) => postMessage({ progress }))
    .then((x) => postMessage(x))
    .catch((e) => postMessage({ error: e.message }))
