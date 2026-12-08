import type { CommandBlock } from '../lib/types';

interface Props {
  blocks: CommandBlock[];
  label: string;
}

/**
 * Output grouped by OSC 133 marks (T-SEN-13): one block per command, its output beneath it,
 * and the exit code as a badge. The badge says the code in words as well as colour, so a
 * failure is not conveyed by colour alone (issue #7).
 */
export function CommandBlocks({ blocks, label }: Props) {
  return (
    <div className="blocks" role="log" aria-label={`Command blocks for ${label}`} aria-live="off" tabIndex={0}>
      {blocks.map(block => (
        <article
          key={block.start}
          className={`block${block.exitCode !== null && block.exitCode !== 0 ? ' block--failed' : ''}`}
          aria-label={`${block.command || 'command'}, ${exitText(block)}`}
        >
          <header className="block__head">
            <code className="block__command">{block.command}</code>
            <ExitBadge block={block} />
          </header>
          {block.output.length > 0 ? (
            <pre className="block__output">{block.output.join('\n')}</pre>
          ) : null}
        </article>
      ))}
    </div>
  );
}

function exitText(block: CommandBlock): string {
  if (!block.complete) return 'running';
  if (block.exitCode === null) return 'exit unknown';
  return `exit ${block.exitCode}`;
}

function ExitBadge({ block }: { block: CommandBlock }) {
  const text = exitText(block);
  if (!block.complete || block.exitCode === null) return <span className="badge badge--muted">{text}</span>;
  if (block.exitCode === 0) return <span className="badge badge--ok">{text}</span>;
  return <span className="badge badge--fatal">{text}</span>;
}
