import type { WASocket } from '../lib/index.js'
import type { CallManager, VideoResource } from '../../voip/dist/index.js'

/** The call manager of a socket: created on the first call and dropped when the socket closes */
export declare const callsOf: (sock: WASocket) => CallManager

/** A still image sent as the video of a call: a path, a URL or a stream, scaled and padded to `width` x `height` */
export declare const createPhotoResource: (
  image: Parameters<typeof import('../../voip/dist/index.js').createVideoResource>[0],
  options?: Partial<Parameters<typeof import('../../voip/dist/index.js').createVideoResource>[1]>
) => VideoResource
