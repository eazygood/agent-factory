import { Outlet, createRootRoute } from '@tanstack/react-router';

import styles from './__root.module.css';

export const Route = createRootRoute({
  component: () => (
    <main className={styles.main}>
      <Outlet />
    </main>
  ),
});
