import assert from 'node:assert/strict';
import { parseDelivery } from './delivery.js';
assert.deepEqual(parseDelivery('{"answer":"Hello","emotion":"happy","language":"en-US"}'), {answer:'Hello', emotion:'happy', language:'en-US'});
assert.equal(parseDelivery('{"answer":"Hello","emotion":"invalid","language":"../x"}').emotion, 'neutral');
assert.equal(parseDelivery('{"answer":"Hello","language":"../x"}').language, 'auto');
assert.equal(parseDelivery('Plain response').answer, 'Plain response');
console.log('Delivery parsing passed');
