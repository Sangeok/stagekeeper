import { matchingWorkflowDesigns } from "../model/workflow-designs";

export function WorkflowDesignExamples({ query }: { query: string }) {
  const designs = matchingWorkflowDesigns(query);
  if (!designs.length) return null;

  return <section aria-label="Workflow design examples" className="flex flex-col gap-2">
    <h3 className="font-medium">Workflow design examples</h3>
    <p className="text-quiet">Use these examples to plan work. They are not published recipes and cannot be added or run.</p>
    {designs.map(design => <details className="rounded border border-edge p-2" key={design.id}>
      <summary className="cursor-pointer font-medium">{design.title}</summary>
      <div className="mt-2 flex flex-col gap-2">
        <p>{design.purpose}</p>
        <dl>
          <dt className="font-medium">Start with</dt><dd>{design.inputs}</dd>
          <dt className="font-medium">Expected result</dt><dd>{design.output}</dd>
          <dt className="font-medium">Access needed</dt><dd>{design.access}</dd>
        </dl>
        <ol className="list-decimal pl-5">{design.steps.map(step => <li key={step}>{step}</li>)}</ol>
        <p><span className="font-medium">If review finds a problem:</span> {design.ifReturned}</p>
      </div>
    </details>)}
  </section>;
}
