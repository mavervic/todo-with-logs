import { useState, useEffect } from 'react'

const FILTERS = ['All', 'Active', 'Completed']

function useTodos() {
  const [todos, setTodos] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('todos')) || []
    } catch {
      return []
    }
  })

  useEffect(() => {
    localStorage.setItem('todos', JSON.stringify(todos))
  }, [todos])

  const addTodo = (text) => {
    const trimmed = text.trim()
    if (!trimmed) return
    setTodos(prev => [
      ...prev,
      { id: crypto.randomUUID(), text: trimmed, done: false, createdAt: Date.now() }
    ])
  }

  const toggleTodo = (id) =>
    setTodos(prev => prev.map(t => t.id === id ? { ...t, done: !t.done } : t))

  const deleteTodo = (id) =>
    setTodos(prev => prev.filter(t => t.id !== id))

  const clearCompleted = () =>
    setTodos(prev => prev.filter(t => !t.done))

  return { todos, addTodo, toggleTodo, deleteTodo, clearCompleted }
}

function AddForm({ onAdd }) {
  const [value, setValue] = useState('')

  const handleSubmit = (e) => {
    e.preventDefault()
    onAdd(value)
    setValue('')
  }

  return (
    <form className="add-form" onSubmit={handleSubmit}>
      <input
        value={value}
        onChange={e => setValue(e.target.value)}
        placeholder="What needs to be done?"
        autoFocus
      />
      <button type="submit" className="btn-add">Add</button>
    </form>
  )
}

function TodoItem({ todo, onToggle, onDelete }) {
  return (
    <li className="todo-item">
      <input
        type="checkbox"
        checked={todo.done}
        onChange={() => onToggle(todo.id)}
      />
      <span className={`todo-text${todo.done ? ' done' : ''}`}>{todo.text}</span>
      <button className="btn-delete" onClick={() => onDelete(todo.id)} title="Delete">✕</button>
    </li>
  )
}

// ── DEV-ONLY: renders a button that throws to test the Error Boundary ────────
function ErrorThrower() {
  const [shouldThrow, setShouldThrow] = useState(false)
  if (shouldThrow) throw new Error('Test error: Error Boundary works! 🎉')
  return (
    <button
      onClick={() => setShouldThrow(true)}
      style={{
        display: 'block', margin: '1rem auto 0',
        padding: '.4rem 1rem', fontSize: '.8rem',
        background: '#fef2f2', color: '#ef4444',
        border: '1.5px dashed #ef4444', borderRadius: '6px',
        cursor: 'pointer',
      }}
    >
      💥 Throw test error
    </button>
  )
}

export default function App() {
  const { todos, addTodo, toggleTodo, deleteTodo, clearCompleted } = useTodos()
  const [filter, setFilter] = useState('All')

  const filtered = todos.filter(t => {
    if (filter === 'Active') return !t.done
    if (filter === 'Completed') return t.done
    return true
  })

  const activeCount = todos.filter(t => !t.done).length
  const completedCount = todos.filter(t => t.done).length

  return (
    <>
      <h1>📝 Todo List</h1>
      <div className="card">
        <AddForm onAdd={addTodo} />

        <div className="filters">
          {FILTERS.map(f => (
            <button
              key={f}
              className={`filter-btn${filter === f ? ' active' : ''}`}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <p className="empty">
            {todos.length === 0 ? 'No todos yet — add one above!' : 'Nothing to show here.'}
          </p>
        ) : (
          <ul className="todo-list">
            {filtered.map(todo => (
              <TodoItem
                key={todo.id}
                todo={todo}
                onToggle={toggleTodo}
                onDelete={deleteTodo}
              />
            ))}
          </ul>
        )}

        <div className="footer">
          <span>{activeCount} item{activeCount !== 1 ? 's' : ''} left</span>
          {completedCount > 0 && (
            <button className="btn-clear" onClick={clearCompleted}>
              Clear completed ({completedCount})
            </button>
          )}
        </div>
      </div>

      {new URLSearchParams(window.location.search).has('test_error') && <ErrorThrower />}
    </>
  )
}
