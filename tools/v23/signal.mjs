// Deliver a signal event inside this isolated child. Never send a shared Windows console signal.
import {cfg,guard} from '../../scripts/v23/config.mjs'
import {start} from '../../scripts/v23/runner.mjs'
guard()
process.once('message',value=>{if(value==='simulate-Ctrl-C')process.emit('SIGINT')}).channel?.unref()
await start(cfg('test'),true)
