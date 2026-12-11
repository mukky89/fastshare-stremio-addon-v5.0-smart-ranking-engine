'use strict';

// Takes over some requests on existing Express routes: for each path, the
// current handlers are removed and replaced by one that serves the request
// itself when `matches(req)` is true and otherwise runs the old handlers.

function runChain(handlers, req, res, done) {
  let index = 0;
  const step = error => {
    if (error || index >= handlers.length) return done(error);
    const handler = handlers[index++];
    try { return handler(req, res, step); } catch (err) { return done(err); }
  };
  step();
}

function wrapRoutes(app, paths, matches, handle) {
  const previous = new Map();
  app._router.stack = app._router.stack.filter(layer => {
    if (!layer.route || !paths.includes(layer.route.path) || !layer.route.methods?.get) return true;
    previous.set(layer.route.path, [...(previous.get(layer.route.path) || []), ...layer.route.stack.map(item => item.handle)]);
    return false;
  });
  for (const routePath of paths) {
    const handlers = previous.get(routePath) || [];
    app.get(routePath, (req, res, next) => {
      if (!matches(req)) return runChain(handlers, req, res, next);
      return Promise.resolve(handle(req, res)).catch(next);
    });
  }
}

module.exports = { wrapRoutes, runChain };
