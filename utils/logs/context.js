// Who is behind the work that is going on right now. Every request starts a context, and everything it sets off,
// down to the last change in the database, can ask for it. Work that the ERP does by itself has none.
const { AsyncLocalStorage } = require('async_hooks');

const storage = new AsyncLocalStorage();
const context = () => storage.getStore() || {};
const within = (values, work) => storage.run(values, work);

module.exports = { context, within };
