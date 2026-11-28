import path from 'node:path';

/**
 * Optional system tray. If the optional dependency is missing or the tray
 * cannot start (headless session, locked-down machine), the service keeps
 * running and the dashboard stays reachable from the shortcut.
 */
export async function createTray({ port, iconPath, actions = {}, logger }) {
  let SysTray;
  try {
    ({ default: SysTray } = await import('systray2'));
  } catch {
    logger?.warn('tray: systray2 is not installed, continuing without a tray icon');
    return null;
  }

  const open = { title: 'Open dashboard', tooltip: 'Open the RecLastMem dashboard', enabled: true };
  const distill = { title: 'Start distillation', tooltip: 'Freeze today\'s notes', enabled: true };
  const push = { title: 'Upload to GitHub', tooltip: 'Commit and push canonical memory', enabled: true };
  const quit = { title: 'Stop service', tooltip: 'Stop RecLastMem', enabled: true };

  try {
    const tray = new SysTray({
      menu: {
        icon: iconPath ?? path.join(import.meta.dirname, 'assets', 'tray.ico'),
        title: 'RecLastMem',
        tooltip: `RecLastMem - 127.0.0.1:${port}`,
        items: [open, distill, push, SysTray.separator, quit],
      },
      debug: false,
      copyDir: false,
    });

    tray.onClick(async (action) => {
      try {
        if (action.item === open || action.item?.title === open.title) {
          actions.openDashboard?.();
        } else if (action.item === distill || action.item?.title === distill.title) {
          await actions.distill?.();
        } else if (action.item === push || action.item?.title === push.title) {
          await actions.push?.();
        } else if (action.item === quit || action.item?.title === quit.title) {
          tray.kill(false);
          actions.quit?.();
        }
      } catch (error) {
        logger?.error(`tray action failed: ${error.message}`);
      }
    });

    await tray.ready();
    logger?.info('tray: ready');

    return {
      async close() {
        try {
          tray.kill(false);
        } catch {
          // Already gone.
        }
      },
    };
  } catch (error) {
    logger?.warn(`tray: cannot start (${error.message}); continuing without it`);
    return null;
  }
}
