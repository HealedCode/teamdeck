import { memo, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import hljs from 'highlight.js/lib/common'
import { CheckIcon, CopyIcon } from './Icons'
import { safeHref } from '../safeUrl'

/** Copies text, then shows a tick for a moment. */
export function CopyButton({
  text,
  label = 'Copy'
}: {
  text: string
  label?: string
}): React.JSX.Element {
  const [done, setDone] = useState(false)
  return (
    <button
      className="copy-btn"
      title={label}
      onClick={(e) => {
        e.stopPropagation()
        window.api.copyText(text)
        setDone(true)
        setTimeout(() => setDone(false), 1200)
      }}
    >
      {done ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
    </button>
  )
}

/** Code as highlight.js colours it: the language from the fence, else its best guess. */
export function Code({ code, lang }: { code: string; lang?: string }): React.JSX.Element {
  let html: string
  try {
    html =
      lang && hljs.getLanguage(lang)
        ? hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
        : code.length < 20_000
          ? hljs.highlightAuto(code).value
          : hljs.highlight(code, { language: 'plaintext' }).value
  } catch {
    html = hljs.highlight(code, { language: 'plaintext' }).value
  }
  return (
    <div className="code-block">
      {/* A header row of its own: the language and the copy button never cover the code. */}
      <div className="code-head">
        <span className="code-lang">{lang ?? ''}</span>
        <CopyButton text={code} label="Copy code" />
      </div>
      {/* highlight.js escapes the code; the markup it returns is only its own spans. */}
      <pre>
        <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  )
}

/** A Claude answer as Markdown, with coloured, copyable code blocks. */
export const MarkdownText = memo(function MarkdownText({
  text
}: {
  text: string
}): React.JSX.Element {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      urlTransform={(url) => safeHref(url) ?? ''}
      components={{
        a: ({ href, children }) =>
          safeHref(href) ? (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ) : (
            <span className="link-off" title="Not a web link; not opened">
              {children}
            </span>
          ),
        // Pictures are not fetched (a path could reach a network share); the link stays.
        img: ({ src, alt }) =>
          typeof src === 'string' && safeHref(src) ? (
            <a href={src} target="_blank" rel="noreferrer">
              {alt || src}
            </a>
          ) : (
            <span className="link-off">{alt || 'image'}</span>
          ),
        pre: ({ children }) => <>{children}</>,
        code: ({ className, children }) => {
          const value = String(children ?? '')
          const lang = /language-([\w-]+)/.exec(className ?? '')?.[1]
          // A fenced block has a language class or spans lines; anything else is inline code.
          return lang || value.includes('\n') ? (
            <Code code={value.replace(/\n$/, '')} lang={lang} />
          ) : (
            <code>{children}</code>
          )
        }
      }}
    >
      {text}
    </Markdown>
  )
})
