// No privileged bridge on the agent workbench API. The management surface
// uses the plugin's user-authenticated HttpModule routes exclusively.
export default {
  modules: {
    Workbench: {
      create() {
        return {
          api: {
            main: {
              async handle() {
                return { status: 404, body: { error: "Use the signed-in owner panel." } };
              },
            },
          },
        };
      },
    },
  },
};
