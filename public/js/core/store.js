import { createEmitter } from './emitter.js';

/**
 * 极简状态容器：set 时按值比较，只有真正发生变化才通知订阅者。
 * 约定：引用类型的字段每次 set 都传入新对象（不可原地修改）。
 * @param {Object} initialState 初始状态
 */
export function createStore(initialState) {
  const emitter = createEmitter();
  const state = { ...initialState };

  return {
    /** @returns {Object} 当前状态（只读使用，不要直接修改） */
    get: () => state,

    /**
     * 合并更新状态
     * @param {Object} patch 需要更新的字段
     */
    set(patch) {
      let changed = false;
      for (const key of Object.keys(patch)) {
        if (!Object.is(state[key], patch[key])) {
          state[key] = patch[key];
          changed = true;
        }
      }
      if (changed) emitter.emit('change', state);
    },

    /**
     * 订阅状态变化
     * @param {(state: Object) => void} fn 回调
     * @returns {() => void} 取消订阅函数
     */
    subscribe(fn) {
      return emitter.on('change', fn);
    },
  };
}
