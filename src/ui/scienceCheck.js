import { check } from '../episodes/audit'
self.onmessage = ({ data }) => postMessage(check(data.model, data.tech))
