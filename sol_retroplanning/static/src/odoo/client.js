/** @odoo-module **/
import { Component } from "@odoo/owl";
import { registry } from "@web/core/registry";
class SolPlanningWorkspace extends Component {
    static template = "sol_retroplanning.Workspace";
    static props = ["*"];
}
registry.category("actions").add("sol_retroplanning.workspace", SolPlanningWorkspace);
