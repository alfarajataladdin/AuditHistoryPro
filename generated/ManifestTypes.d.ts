/*
*This is auto generated from the ControlManifest.Input.xml file
*/

// Define IInputs and IOutputs Type. They should match with ControlManifest.
export interface IInputs {
    hostField: ComponentFramework.PropertyTypes.StringProperty;
    enableRestore: ComponentFramework.PropertyTypes.EnumProperty<"true" | "false">;
    defaultView: ComponentFramework.PropertyTypes.EnumProperty<"timeline" | "compare" | "lifecycle">;
    maskedColumns: ComponentFramework.PropertyTypes.StringProperty;
    maxRecords: ComponentFramework.PropertyTypes.WholeNumberProperty;
    apiVersion: ComponentFramework.PropertyTypes.StringProperty;
}
export interface IOutputs {
    hostField?: string;
}
