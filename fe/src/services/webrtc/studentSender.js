import echo from '../reverb'
import api from '../api'
import { getRtcConfiguration } from './iceConfig'
import { StudentSenderCore } from './studentSenderCore'

/**
 * Singleton WebRTC Sender phía Sinh viên sử dụng Reverb Echo + Axios API.
 */
export class StudentSender extends StudentSenderCore {
  constructor(deps = {}) {
    super({
      echo,
      api,
      getRtcConfiguration,
      ...deps,
    })
  }
}

export default new StudentSender()
