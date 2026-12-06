// Each successful move removes exactly one card from the shared table.
export class CardTable {
  constructor(){this.cards=[4,1,6,3,5,2];this.version=0}
  play(card,version){
    if(version!==this.version || !this.cards.includes(card) || card!==Math.min(...this.cards))return false
    this.cards=this.cards.filter(n=>n!==card)
    this.version++
    return true
  }
}
