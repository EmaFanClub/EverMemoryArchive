// No agent API. Asset files never leave the browser.
export default {
  modules: {
    Workbench: {
      create() {
        return {
          api: {
            main: {
              async handle() {
                return { status: 404, body: { error: "Open EMA Rooms in Penguin." } };
              },
            },
          },
        };
      },
    },
  },
};
