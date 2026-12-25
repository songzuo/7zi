#!/usr/bin/env node

/**
 * Todo List CLI - Full CRUD operations backed by an in-memory store.
 *
 * Commands:
 *   todo add <text> [id]   - Create a todo (auto-ID if omitted; rejects duplicate ids)
 *   todo get <id>          - Read one todo by id
 *   todo get-all           - Read all todos
 *   todo delete <id>       - Delete a todo by id
 *
 * The store is an in-memory array (module-level state). A small JSON snapshot
 * file is used only to rehydrate the in-memory state on process start, so
 * separate CLI invocations share state. Set TODO_STATE_FILE to override the
 * snapshot location. All responses are JSON (stdout; errors to stderr).
 */

'use strict';

const fs = require('fs');
const path = require('path');

const STATE_FILE =
  process.env.TODO_STATE_FILE || path.join(__dirname, 'todo-state.json');

// ---------------------------------------------------------------------------
// In-memory state (source of truth while the process runs)
// ---------------------------------------------------------------------------
let todos = []; // Array<{ id: number|string, text: string }>

// ---------------------------------------------------------------------------
// Snapshot persistence (bootstrap for in-memory state across CLI invocations)
// ---------------------------------------------------------------------------

function loadSnapshot() {
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) todos = parsed;
  } catch {
    // No snapshot yet (first run) or unreadable/corrupt snapshot -> start empty
    todos = [];
  }
}

function saveSnapshot() {
  fs.writeFileSync(STATE_FILE, JSON.stringify(todos, null, 2), 'utf8');
}

// ---------------------------------------------------------------------------
// Store operations (pure in-memory CRUD)
// ---------------------------------------------------------------------------

function parseId(input) {
  if (input === undefined) return undefined;
  const num = Number.parseInt(input, 10);
  return Number.isNaN(num) ? input : num;
}

function findTodoIndex(id) {
  return todos.findIndex((t) => t.id === id);
}

/** Create. Throws on duplicate id. Auto-generates a unique id when omitted. */
function addTodo(text, id) {
  if (id !== undefined) {
    const existing = findTodoIndex(id);
    if (existing >= 0) {
      const err = new Error(`Todo with id "${id}" already exists`);
      err.code = 'DUPLICATE_ID';
      throw err;
    }
    todos.push({ id, text });
    return todos[todos.length - 1];
  }
  // Auto-generate: max numeric id + 1, or 1
  let nextId = 1;
  for (const t of todos) {
    if (typeof t.id === 'number' && t.id >= nextId) nextId = t.id + 1;
  }
  todos.push({ id: nextId, text });
  return todos[todos.length - 1];
}

/** Read one. Returns undefined when not found. */
function getTodo(id) {
  return todos.find((t) => t.id === id);
}

/** Read all. */
function getAllTodos() {
  return todos.slice();
}

/** Delete. Returns the removed item or undefined. */
function deleteTodo(id) {
  const idx = findTodoIndex(id);
  if (idx < 0) return undefined;
  return todos.splice(idx, 1)[0];
}

// ---------------------------------------------------------------------------
// CLI entry
// ---------------------------------------------------------------------------

function out(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function fail(obj) {
  process.stderr.write(JSON.stringify(obj) + '\n');
  process.exitCode = 1;
}

function main(argv) {
  const [cmd, ...rest] = argv;

  switch (cmd) {
    case 'add': {
      const text = rest[0];
      const id = rest[1] !== undefined ? parseId(rest[1]) : undefined;
      if (!text) return fail({ error: 'Usage: todo add <text> [id]' });
      try {
        const item = addTodo(text, id);
        saveSnapshot();
        return out({ success: true, id: item.id, text: item.text });
      } catch (e) {
        if (e.code === 'DUPLICATE_ID') return fail({ error: e.message });
        return fail({ error: 'Failed to add todo' });
      }
    }

    case 'get': {
      if (rest[0] === undefined) return fail({ error: 'Usage: todo get <id>' });
      const id = parseId(rest[0]);
      const item = getTodo(id);
      if (!item) return fail({ error: `Todo with id "${id}" not found` });
      return out(item);
    }

    case 'get-all': {
      return out(getAllTodos());
    }

    case 'delete': {
      if (rest[0] === undefined) return fail({ error: 'Usage: todo delete <id>' });
      const id = parseId(rest[0]);
      const removed = deleteTodo(id);
      if (!removed) return fail({ error: `Todo with id "${id}" not found` });
      saveSnapshot();
      return out({ success: true, deletedId: removed.id, text: removed.text });
    }

    case undefined:
    case 'help':
    case '--help':
    case '-h':
      return out({
        usage: 'todo <command> [args]',
        commands: {
          add: 'todo add <text> [id]',
          get: 'todo get <id>',
          'get-all': 'todo get-all',
          delete: 'todo delete <id>',
        },
      });

    default:
      return fail({
        error: `Unknown command "${cmd}". Commands: add, get, get-all, delete`,
      });
  }
}

loadSnapshot();
main(process.argv.slice(2));

// Export the store for programmatic use (in-memory CRUD API)
module.exports = { addTodo, getTodo, getAllTodos, deleteTodo, parseId };
