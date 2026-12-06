/**
 * A background scene asking the homepage to open a project's preview (a
 * Career Gallery tile was clicked). The detail is the project id. The page
 * opens it only if it is in the list as filtered; otherwise nothing opens.
 */
export const OPEN_PROJECT_EVENT = "showcase:open-project";

export const requestOpenProject = (projectId: string) =>
  window.dispatchEvent(new CustomEvent<string>(OPEN_PROJECT_EVENT, { detail: projectId }));
