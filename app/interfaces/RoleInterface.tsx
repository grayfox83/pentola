export type RoleGender = "male" | "female";

export interface RoleInterface {
    id:number,
    name: string
    /** Явный пол роли: Руслан читает мужские, Наташа — женские. */
    gender?: RoleGender;
}