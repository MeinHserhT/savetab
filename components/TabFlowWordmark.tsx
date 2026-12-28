export interface TabFlowWordmarkProps {
  className?: string;
  variant?: 'brand' | 'mono';
  size?: 'header' | 'footer';
}

/**
 * TabFlow G6 ("Gloock + WindSong") editorial wordmark.
 * Pairs sculpted Gloock serif ("Tab") with flowing WindSong script ("flow").
 * Colors resolve via CSS custom properties in app/globals.css so dark/light
 * theme transitions happen in pure CSS without hydration mismatch or FOUC.
 */
export function TabFlowWordmark({
  className,
  variant = 'brand',
  size = 'header',
}: TabFlowWordmarkProps) {
  const classes = [
    'tf-wordmark',
    variant === 'mono' ? 'tf-wordmark--mono' : '',
    size === 'footer' ? 'tf-wordmark--footer' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes}>
      <span className="sr-only">TabFlow</span>
      <span aria-hidden="true" className="tf-wordmark-tab">
        Tab
      </span>
      <span aria-hidden="true" className="tf-wordmark-flow">
        flow
      </span>
    </span>
  );
}
