import echo from '../reverb'
import api from '../api'
import { getRtcConfiguration } from './iceConfig'
import { TeacherReceiverCore } from './teacherReceiverCore'

/**
 * Singleton WebRTC Receiver phía Giảng viên sử dụng Reverb Echo + Axios API.
 */
export class TeacherReceiver extends TeacherReceiverCore {
  constructor(deps = {}) {
    super({
      echo,
      api,
      getRtcConfiguration,
      ...deps,
    })
  }
}

export default new TeacherReceiver()
