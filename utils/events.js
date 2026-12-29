const { EventEmitter } = require('events');
const bus = new EventEmitter();
const emitEvent = (type, payload) => { setImmediate(() => bus.emit('event', { type, ...payload })); };
const onEvent = (handler) => bus.on('event', handler);
module.exports = { emitEvent, onEvent };
