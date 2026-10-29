export class Genre {
  public constructor(
    public readonly id: string,
    public readonly name: string,
    public readonly createdAt: Date = new Date(),
    public readonly isDefault: boolean = false,
    /** The Google Drive folder this shelf stands for, when it was made from one: downloads from
     *  that folder keep coming here whatever the shelf is called (it can be renamed). */
    public readonly driveFolderId?: string,
  ) {}

  /** The same shelf under another name; its Drive folder stays linked. */
  public renamed(name: string): Genre { return new Genre(this.id, name, this.createdAt, this.isDefault, this.driveFolderId); }

  /** A genre is one shelf, whatever id it arrived with: "Aventura", "aventura" and
   *  " Aventura " name the same genre. Used to find it before ever creating another. */
  public static sameName(left: string, right: string): boolean {
    const key = (name: string): string => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("pt-BR");
    return key(left) === key(right);
  }
}
