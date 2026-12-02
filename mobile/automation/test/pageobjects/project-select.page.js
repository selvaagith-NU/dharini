// Page Object for the "Select a project" screen, shown after login ONLY when
// the user belongs to more than one project. Projects are listed in sections,
// one section per workspace.
//
// Accessibility labels (from the app):
//   heading         "Select a project"
//   workspace header "E2E SECOND WORKSPACE · 1 project"   (upper-case, with a count)
//   project card     "<project name>\n<project code>"       e.g. "E2E Second Project\nE2E-002"
//
// Project CODES are unique across all workspaces, so we pick a card by its code.
class ProjectSelectPage {
  get heading() {
    return $('~Select a project');
  }

  // The header text is rendered upper-case with a count, so match the name
  // case-insensitively.
  workspaceHeader(workspaceName) {
    return $(`android=new UiSelector().descriptionMatches("(?i).*${escapeRegex(workspaceName)}.*")`);
  }

  projectCard(projectCode) {
    return $(`android=new UiSelector().descriptionContains("${projectCode}")`);
  }

  async selectProject(projectCode) {
    await this.projectCard(projectCode).click();
  }
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export default new ProjectSelectPage();
