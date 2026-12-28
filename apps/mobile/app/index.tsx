import { BootSplash } from '../src/components/boot-splash';

/** The root navigator redirects to the sign-in screen or the tab workspace once the session hydrates. */
export default function Index() {
  return <BootSplash />;
}
