import { TextEncoder, TextDecoder } from 'util';

global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder as any;

// Mock Chrome API for tests
(global as any).chrome = {
  runtime: {},
  storage: {
    local: {
      get: jest.fn(() => Promise.resolve({})),
      set: jest.fn((_value, callback) => { callback?.(); return Promise.resolve() }),
      remove: jest.fn((_value, callback) => { callback?.(); return Promise.resolve() }),
      clear: jest.fn((callback) => { callback?.(); return Promise.resolve() })
    },
    sync: {
      get: jest.fn(() => Promise.resolve({})),
      set: jest.fn((_value, callback) => { callback?.(); return Promise.resolve() }),
      remove: jest.fn((_value, callback) => { callback?.(); return Promise.resolve() }),
      clear: jest.fn((callback) => { callback?.(); return Promise.resolve() })
    }
  }
};
