import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import type { CommandBlock, CommandBlockList } from '../lib/types';

interface Props {
  sessionId: string;
  /** Changes when a command starts or ends, which is when the list is fetched again. */
  version: number;
  label: string;
  onClose: () => void;
}

/**
 * The commands a session ran, each with its output and exit code (T-SEN-13).
 *
 * Shown beside the terminal, never instead of it: the prompt, a running program and full-screen
 * programs all stay where they are. The badge says the exit code in words as well as colour, so a
 * failure is not conveyed by colour alone (issue #7).
 */
export function CommandBlocks({ sessionId, version, label, onClose }: Props) {
  const [list, setList] = useState<CommandBlockList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.blocks(sessionId)
      .then(next => { if (!cancelled) { setList(next); setError(null); } })
      .catch(caught => { if (!cancelled) setError((caught as Error).message); });
    return () => { cancelled = true; };
  }, [sessionId, version]);

  useEffect(() => {
    const node = bodyRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [list]);

  const blocks = list?.blocks ?? [];
  return (
    <aside className="commands" role="region" aria-label={`Commands in ${label}`}>
      <header className="commands__head">
        <span className="commands__title">Commands</span>
        <button type="button" className="button button--ghost" onClick={onClose}>Close commands</button>
      </header>
      <div className="commands__body" ref={bodyRef} role="log" aria-live="off" tabIndex={0}>
        {error ? <p className="commands__note" role="alert">{error}</p> : null}
        {list?.dropped ? <p className="commands__note">{list.dropped} older {list.dropped === 1 ? 'command is' : 'commands are'} no longer kept.</p> : null}
        {list && blocks.length === 0 ? <Empty setup={list.setup} /> : null}
        {blocks.map(block => <Block key={block.id} block={block} />)}
      </div>
    </aside>
  );
}

function Empty({ setup }: { setup: CommandBlockList['setup'] }) {
  if (!setup) return <p className="commands__note">Command lists are not available for this shell.</p>;
  return (
    <div className="commands__note">
      <p>No commands yet. If they do not appear when you run one, add this line to <code>{setup.profile}</code> and open a new tab:</p>
      <pre className="commands__setup">{setup.line}</pre>
    </div>
  );
}

function Block({ block }: { block: CommandBlock }) {
  const status = exitText(block);
  const failed = block.complete && block.exitCode !== null && block.exitCode !== 0;
  return (
    <article className={`block${failed ? ' block--failed' : ''}`} aria-label={`${block.command || 'command'}, ${status}`}>
      <header className="block__head">
        <code className="block__command">{block.command}</code>
        <span className={`badge badge--${failed ? 'fatal' : block.complete && block.exitCode === 0 ? 'ok' : 'muted'}`}>{status}</span>
      </header>
      {block.truncated ? <p className="commands__note">The start of this output is no longer kept.</p> : null}
      {block.output.length > 0 ? <pre className="block__output">{block.output.join('\n')}</pre> : null}
    </article>
  );
}

function exitText(block: CommandBlock): string {
  if (!block.complete) return 'running';
  return block.exitCode === null ? 'exit unknown' : `exit ${block.exitCode}`;
}
