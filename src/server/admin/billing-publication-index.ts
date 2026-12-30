type Deadline = { id: string; at: number };

export class MemberDeadlines {
  private readonly heap: Deadline[] = [];
  private readonly positions = new Map<string, number>();

  private swap(left: number, right: number) {
    const heap = this.heap;
    [heap[left], heap[right]] = [heap[right], heap[left]];
    this.positions.set(heap[left].id, left);
    this.positions.set(heap[right].id, right);
  }

  private moveUp(index: number) {
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.heap[parent].at <= this.heap[index].at) break;
      this.swap(parent, index);
      index = parent;
    }
  }

  private moveDown(index: number) {
    const heap = this.heap;
    while (index * 2 + 1 < heap.length) {
      const left = index * 2 + 1;
      const right = left + 1;
      const child = right < heap.length && heap[right].at < heap[left].at ? right : left;
      if (heap[index].at <= heap[child].at) break;
      this.swap(index, child);
      index = child;
    }
  }

  set(id: string, at: number | undefined) {
    const index = this.positions.get(id);
    if (index !== undefined) {
      if (this.heap[index].at === at) return;
      const last = this.heap.pop()!;
      this.positions.delete(id);
      if (index < this.heap.length) {
        this.heap[index] = last;
        this.positions.set(last.id, index);
        this.moveUp(index);
        this.moveDown(index);
      }
    }
    if (at === undefined) return;
    const end = this.heap.length;
    this.heap.push({ id, at });
    this.positions.set(id, end);
    this.moveUp(end);
  }

  due(asOf: number) {
    const ids: string[] = [];
    let checked = 0;
    const visit = (index: number) => {
      const deadline = this.heap[index];
      if (!deadline) return;
      checked++;
      if (deadline.at > asOf) return;
      ids.push(deadline.id);
      visit(2 * index + 1);
      visit(2 * index + 2);
    };
    visit(0);
    return { ids, checked };
  }
}
