/** Text that flips in letter by letter, like a departure board. Give it a `key` to replay it. */
export function Flap({ text }: { text: string }) {
  const words = text.split(" ");
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden>
        {words.map((word, w) => {
          const before = words.slice(0, w).join(" ").length;
          return (
            <span key={w} className="inline-block whitespace-nowrap">
              {[...word].map((ch, i) => (
                <span key={i} className="flap" style={{ animationDelay: `${(before + i) * 22}ms` }}>
                  {ch}
                </span>
              ))}
              {w < words.length - 1 && <span className="inline-block w-[0.26em]" />}
            </span>
          );
        })}
      </span>
    </>
  );
}
