import { randomInt } from 'node:crypto'
import { once } from 'node:events'

export async function listenForTestHttp(server) {
  // Some Windows dynamic port ranges include ports that fetch rejects.
  for (let attempt = 0; attempt < 16; attempt++) {
    server.listen(randomInt(49152, 65536), '127.0.0.1')
    try {
      await once(server, 'listening')
      return server
    } catch (error) {
      if (error.code !== 'EADDRINUSE' && error.code !== 'EACCES') throw error
    }
  }
  throw new Error('Could not bind a loopback HTTP test port')
}
