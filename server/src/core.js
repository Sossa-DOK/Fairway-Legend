'use strict';
// The game's own simulation, loaded straight from the web build so the server can never drift
// from what players run. Do not copy core.js into server/: require it from web/src.
const path = require('path');
module.exports = require(path.join(__dirname, '..', '..', 'web', 'src', 'core.js'));
