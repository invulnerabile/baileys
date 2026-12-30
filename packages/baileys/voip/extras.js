import { createCallManager, createVideoResource } from '../../voip/dist/index.js'

const managers = new WeakMap()

export const callsOf = (sock) => {
  let calls = managers.get(sock)
  if (!calls) {
    calls = createCallManager(sock)
    managers.set(sock, calls)
    sock.ev.on('connection.update', ({ connection }) => {
      if (connection !== 'close') return
      managers.delete(sock)
      void Promise.resolve(calls.destroy()).catch(() => {})
    })
  }
  return calls
}

export const createPhotoResource = (image, options = {}) => {
  const { width = 480, height = 640, fps = 15, inputArgs = [], ...rest } = options
  return createVideoResource(image, {
    ...rest,
    width,
    height,
    fps,
    inputArgs: ['-loop', '1', ...inputArgs]
  })
}
