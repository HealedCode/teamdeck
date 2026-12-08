import { describe, expect, it } from 'vitest'
import { diffRows, editCounts, edits, relPath } from '../src/renderer/src/toolText'

describe('relPath', () => {
  it('makes a path inside the project relative', () => {
    expect(relPath('/home/dev/my-app/src/index.ts', '/home/dev/my-app')).toBe('src/index.ts')
    expect(relPath('/home/dev/my-app/src/index.ts', '/home/dev/my-app/')).toBe('src/index.ts')
  })

  it('handles Windows paths without regard to case or slash direction', () => {
    expect(relPath('C:\\Code\\My-App\\src\\a.ts', 'c:/code/my-app')).toBe('src/a.ts')
  })

  it('leaves a path outside the project as it is', () => {
    expect(relPath('/home/dev/my-app-old/a.ts', '/home/dev/my-app')).toBe(
      '/home/dev/my-app-old/a.ts'
    )
    expect(relPath('C:\\other\\a.ts', 'C:\\Code\\my-app')).toBe('C:\\other\\a.ts')
  })

  it('leaves the path alone without a project folder or path', () => {
    expect(relPath('/a/b.ts')).toBe('/a/b.ts')
    expect(relPath('', '/a')).toBe('')
  })
})

describe('diffRows', () => {
  it('folds equal text into a single gap', () => {
    expect(diffRows('a\nb\n', 'a\nb\n')).toEqual({
      rows: [{ kind: 'gap', text: '' }],
      added: 0,
      removed: 0
    })
  })

  it('counts added and removed lines', () => {
    const d = diffRows('one\ntwo\nthree\n', 'one\nTWO\nthree\nfour\n')
    expect(d.added).toBe(2)
    expect(d.removed).toBe(1)
    expect(d.rows).toEqual([
      { kind: 'same', text: 'one' },
      { kind: 'del', text: 'two' },
      { kind: 'add', text: 'TWO' },
      { kind: 'same', text: 'three' },
      { kind: 'add', text: 'four' }
    ])
  })

  it('treats new text as all added', () => {
    expect(diffRows('', 'x\ny')).toMatchObject({ added: 2, removed: 0 })
  })

  it('folds long unchanged runs into one gap, keeping three lines of context', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`)
    const after = lines.slice()
    after[10] = 'changed'
    const d = diffRows(lines.join('\n') + '\n', after.join('\n') + '\n')
    expect(d.rows.map((r) => r.kind)).toEqual([
      'gap',
      'same',
      'same',
      'same',
      'del',
      'add',
      'same',
      'same',
      'same',
      'gap'
    ])
    expect(d.rows[1].text).toBe('line 7')
    expect(d.rows[8].text).toBe('line 13')
  })
})

describe('edits', () => {
  it('reads an Edit', () => {
    expect(edits('Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' })).toEqual([
      { before: 'x', after: 'y' }
    ])
    expect(edits('Edit', { file_path: 'a.ts', old_string: 'x' })).toEqual([
      { before: 'x', after: '' }
    ])
  })

  it('reads every change of a MultiEdit', () => {
    expect(
      edits('MultiEdit', {
        file_path: 'a.ts',
        edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c' }]
      })
    ).toEqual([
      { before: 'a', after: 'b' },
      { before: 'c', after: '' }
    ])
  })

  it('reads a Write as all new text', () => {
    expect(edits('Write', { file_path: 'a.ts', content: 'hello' })).toEqual([
      { before: '', after: 'hello' }
    ])
  })

  it('gives null for anything else', () => {
    expect(edits('Edit', null)).toBeNull()
    expect(edits('Edit', { old_string: 'x' })).toBeNull()
    expect(edits('Edit', { file_path: 'a.ts' })).toBeNull()
    expect(edits('Bash', { file_path: 'a.ts', command: 'ls' })).toBeNull()
  })
})

describe('editCounts', () => {
  it('sums the lines over every change', () => {
    expect(
      editCounts('MultiEdit', {
        file_path: 'a.ts',
        edits: [
          { old_string: 'a\nb', new_string: 'a\nB\nC' },
          { old_string: 'gone', new_string: '' }
        ]
      })
    ).toEqual({ added: 2, removed: 2 })
  })

  it('counts a Write', () => {
    expect(editCounts('Write', { file_path: 'a.ts', content: 'one\ntwo\nthree\n' })).toEqual({
      added: 3,
      removed: 0
    })
  })

  it('gives null for a tool that edits nothing', () => {
    expect(editCounts('Read', { file_path: 'a.ts' })).toBeNull()
  })
})
