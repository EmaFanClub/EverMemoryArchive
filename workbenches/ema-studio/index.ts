// Studio calls the authenticated EMA server routes directly, not a second chat service.
const Workbench = {
  create() {
    const main = { async handle() { return { status: 404 } } }
    return { api: { main } }
  },
}

export default { modules: { Workbench } }
