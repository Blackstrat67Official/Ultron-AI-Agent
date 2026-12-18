'use strict';

const anthropic = require('./anthropic');
const openai = require('./openai');

/** Restituisce l'adattatore giusto per il tipo di provider. */
function adapterFor(kind) {
  return kind === 'anthropic' ? anthropic : openai;
}

module.exports = { adapterFor, ollamaCaps: openai.ollamaCaps };
